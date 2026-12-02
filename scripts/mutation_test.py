"""AST-based mutation testing runner for backend Python modules.

Runs isolated pytest subprocesses against temporary workspace copies so the
repository working tree is never modified during mutant evaluation.
"""

from __future__ import annotations

import argparse
import ast
import concurrent.futures
import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import asdict, dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"

DEFAULT_TARGETS: dict[str, list[str]] = {
    "app/modules/monitors/backoff.py": [
        "tests/unit/test_backoff.py",
        "tests/unit/test_backoff_review.py",
    ],
    "app/modules/monitors/checker.py": [
        "tests/unit/test_checker.py",
    ],
    "app/modules/monitors/scheduler.py": [
        "tests/unit/test_scheduler.py",
    ],
    "app/modules/incidents/service.py": [
        "tests/unit/test_incidents.py",
        "tests/unit/test_incident_state_machine.py",
        "tests/unit/test_incident_reads.py",
        "tests/unit/test_incident_e2e.py",
    ],
    "app/modules/alerts/dispatcher.py": [
        "tests/unit/test_alert_dispatch.py",
    ],
    "app/modules/alerts/senders.py": [
        "tests/unit/test_alert_dispatch.py",
    ],
    "app/core/crypto.py": [
        "tests/unit/test_crypto.py",
    ],
    "app/auth/tokens.py": [
        "tests/unit/test_auth_tokens.py",
    ],
    "app/auth/dependencies.py": [
        "tests/unit/test_auth_dependencies.py",
        "tests/unit/test_rbac.py",
    ],
    "app/auth/password.py": [
        "tests/unit/test_auth_password.py",
    ],
    "app/services/email_sender.py": [
        "tests/unit/test_email_sender.py",
    ],
    "app/modules/importer/ssrf.py": [
        "tests/unit/test_importer_service.py",
    ],
    "app/modules/results/recorder.py": [
        "tests/unit/test_results_recorder.py",
    ],
    "app/workers/failure.py": [
        "tests/unit/test_workers.py",
    ],
    "app/modules/team/service.py": [
        "tests/unit/test_team_service.py",
        "tests/unit/test_rbac.py",
    ],
    "app/modules/channels/service.py": [
        "tests/unit/test_channel_service.py",
        "tests/unit/test_channel_router.py",
    ],
    "app/modules/results/service.py": [
        "tests/unit/test_results_service.py",
    ],
    "app/modules/ai/service.py": [
        "tests/unit/test_ai_service.py",
        "tests/unit/test_ai_worker_analysis.py",
    ],
}

_COMPARE_SWAPS: dict[type[ast.cmpop], list[type[ast.cmpop]]] = {
    ast.Lt: [ast.LtE, ast.GtE],
    ast.LtE: [ast.Lt, ast.Gt],
    ast.Gt: [ast.GtE, ast.LtE],
    ast.GtE: [ast.Gt, ast.Lt],
    ast.Eq: [ast.NotEq],
    ast.NotEq: [ast.Eq],
    ast.Is: [ast.IsNot],
    ast.IsNot: [ast.Is],
    ast.In: [ast.NotIn],
    ast.NotIn: [ast.In],
}

_BINOP_SWAPS: dict[type[ast.operator], type[ast.operator]] = {
    ast.Add: ast.Sub,
    ast.Sub: ast.Add,
    ast.Mult: ast.FloorDiv,
    ast.Div: ast.Mult,
    ast.FloorDiv: ast.Div,
    ast.Mod: ast.FloorDiv,
}

_AUGASSIGN_SWAPS: dict[type[ast.operator], type[ast.operator]] = {
    ast.Add: ast.Sub,
    ast.Sub: ast.Add,
}


@dataclass(frozen=True)
class MutantSpec:
    """Description of one single-point AST mutation."""

    mutant_id: int
    module_path: str
    line: int
    col: int
    operator: str
    description: str
    mutated_source: str


@dataclass(frozen=True)
class MutantResult:
    """Execution outcome for one evaluated mutant."""

    mutant_id: int
    module_path: str
    line: int
    operator: str
    description: str
    status: str  # "killed" | "survived" | "timeout"
    duration_s: float


def _is_logger_or_print_call(node: ast.AST) -> bool:
    if not isinstance(node, ast.Call):
        return False
    func = node.func
    if isinstance(func, ast.Name) and func.id == "print":
        return True
    if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name):
        return func.value.id in {"logger", "logging", "log"}
    return False


def _is_main_guard(node: ast.AST) -> bool:
    if not isinstance(node, ast.If):
        return False
    test = node.test
    return (
        isinstance(test, ast.Compare)
        and isinstance(test.left, ast.Name)
        and test.left.id == "__name__"
        and len(test.comparators) == 1
        and isinstance(test.comparators[0], ast.Constant)
        and test.comparators[0].value == "__main__"
    )


def _is_docstring_expr(parent: ast.AST, node: ast.AST) -> bool:
    if not isinstance(parent, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
        return False
    body = getattr(parent, "body", [])
    return bool(
        body
        and body[0] is node
        and isinstance(node, ast.Expr)
        and isinstance(node.value, ast.Constant)
        and isinstance(node.value.value, str)
    )


def _is_raise_message(parent: ast.AST, node: ast.AST) -> bool:
    return isinstance(parent, ast.Raise) or (
        isinstance(parent, ast.Call)
        and isinstance(parent.func, ast.Name)
        and parent.func.id.endswith("Error")
        and isinstance(node, ast.Constant)
        and isinstance(node.value, str)
    )


def _collect_skip_ids(tree: ast.AST) -> set[int]:
    """Identify AST node IDs whose subtrees should not be mutated."""
    skip_ids: set[int] = set()

    def mark_subtree(root: ast.AST | None) -> None:
        if root is None:
            return
        for child in ast.walk(root):
            skip_ids.add(id(child))

    for parent in ast.walk(tree):
        if _is_logger_or_print_call(parent) or _is_main_guard(parent):
            mark_subtree(parent)
            continue
        if isinstance(parent, ast.arg):
            mark_subtree(parent.annotation)
        elif isinstance(parent, (ast.FunctionDef, ast.AsyncFunctionDef)):
            mark_subtree(parent.returns)
        elif isinstance(parent, ast.AnnAssign):
            mark_subtree(parent.annotation)
        for child in ast.iter_child_nodes(parent):
            if _is_docstring_expr(parent, child) or _is_raise_message(parent, child):
                mark_subtree(child)
    return skip_ids


def _is_string_or_list_expr(node: ast.AST) -> bool:
    if isinstance(node, (ast.JoinedStr, ast.List, ast.Tuple)):
        return True
    if isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)):
        return True
    return False


def generate_mutants(source: str, module_path: str, start_id: int = 1) -> list[MutantSpec]:
    """Generate single-point AST mutants for the given Python source."""
    tree = ast.parse(source)
    skip_ids = _collect_skip_ids(tree)
    mutants: list[MutantSpec] = []
    next_id = start_id

    # Walk nodes with deterministic ordering by (lineno, col_offset)
    candidates: list[ast.AST] = [
        node for node in ast.walk(tree) if id(node) not in skip_ids and hasattr(node, "lineno")
    ]
    candidates.sort(key=lambda n: (getattr(n, "lineno", 0), getattr(n, "col_offset", 0)))

    node_index_map = {id(node): idx for idx, node in enumerate(ast.walk(tree))}

    def emit(
        target_idx: int, line: int, col: int, operator: str, desc: str, mutator: object
    ) -> None:
        nonlocal next_id
        cloned = copy.deepcopy(tree)
        cloned_nodes = list(ast.walk(cloned))
        target_node = cloned_nodes[target_idx]
        mutator(target_node)  # type: ignore[operator]
        ast.fix_missing_locations(cloned)
        mutated_src = ast.unparse(cloned) + "\n"
        mutants.append(
            MutantSpec(
                mutant_id=next_id,
                module_path=module_path,
                line=line,
                col=col,
                operator=operator,
                description=desc,
                mutated_source=mutated_src,
            )
        )
        next_id += 1

    for node in candidates:
        idx = node_index_map[id(node)]
        line = getattr(node, "lineno", 0)
        col = getattr(node, "col_offset", 0)

        if isinstance(node, ast.Compare):
            for op_pos, op in enumerate(node.ops):
                swaps = _COMPARE_SWAPS.get(type(op), [])
                for new_op_cls in swaps:

                    def _swap_cmp(
                        n: ast.Compare, p: int = op_pos, cls: type[ast.cmpop] = new_op_cls
                    ) -> None:
                        n.ops[p] = cls()

                    emit(
                        idx,
                        line,
                        col,
                        "CompareOp",
                        f"{type(op).__name__} -> {new_op_cls.__name__}",
                        _swap_cmp,
                    )

        elif isinstance(node, ast.BoolOp):
            new_op_cls = ast.Or if isinstance(node.op, ast.And) else ast.And

            def _swap_bool(n: ast.BoolOp, cls: type[ast.boolop] = new_op_cls) -> None:
                n.op = cls()

            emit(
                idx,
                line,
                col,
                "BoolOp",
                f"{type(node.op).__name__} -> {new_op_cls.__name__}",
                _swap_bool,
            )

        elif isinstance(node, ast.BinOp):
            if _is_string_or_list_expr(node.left) or _is_string_or_list_expr(node.right):
                continue
            new_op = _BINOP_SWAPS.get(type(node.op))
            if new_op is not None:

                def _swap_bin(n: ast.BinOp, cls: type[ast.operator] = new_op) -> None:
                    n.op = cls()

                emit(
                    idx,
                    line,
                    col,
                    "BinOp",
                    f"{type(node.op).__name__} -> {new_op.__name__}",
                    _swap_bin,
                )

        elif isinstance(node, ast.AugAssign):
            if _is_string_or_list_expr(node.value):
                continue
            new_op = _AUGASSIGN_SWAPS.get(type(node.op))
            if new_op is not None:

                def _swap_aug(n: ast.AugAssign, cls: type[ast.operator] = new_op) -> None:
                    n.op = cls()

                emit(
                    idx,
                    line,
                    col,
                    "AugAssign",
                    f"{type(node.op).__name__}= -> {new_op.__name__}=",
                    _swap_aug,
                )

        elif isinstance(node, ast.UnaryOp):
            if isinstance(node.op, ast.USub):

                def _swap_usub(n: ast.UnaryOp) -> None:
                    n.op = ast.UAdd()

                emit(idx, line, col, "UnaryOp", "USub (-) -> UAdd (+)", _swap_usub)

        elif isinstance(node, ast.If):
            # Negate branch condition: `if cond:` -> `if not (cond):`
            def _negate_if(n: ast.If) -> None:
                n.test = ast.UnaryOp(op=ast.Not(), operand=n.test)

            emit(idx, line, col, "NegateIf", "if cond -> if not (cond)", _negate_if)

        elif isinstance(node, ast.Constant):
            val = node.value
            if isinstance(val, bool):
                new_val = not val

                def _flip_bool(n: ast.Constant, nv: bool = new_val) -> None:
                    n.value = nv

                emit(idx, line, col, "BoolConst", f"{val} -> {new_val}", _flip_bool)
            elif isinstance(val, int) and not isinstance(val, bool):
                new_int = 1 if val == 0 else (0 if val == 1 else val + 1)

                def _mutate_int(n: ast.Constant, nv: int = new_int) -> None:
                    n.value = nv

                emit(idx, line, col, "IntConst", f"{val} -> {new_int}", _mutate_int)

        elif isinstance(node, ast.Break):
            pass

        elif isinstance(node, ast.Return) and node.value is not None:
            is_trivial_const = isinstance(node.value, ast.Constant) and (
                node.value.value is None or isinstance(node.value.value, bool)
            )
            if not is_trivial_const:

                def _null_return(n: ast.Return) -> None:
                    n.value = ast.Constant(value=None)

                emit(idx, line, col, "ReturnNone", "return <expr> -> return None", _null_return)

    return mutants


def _find_python_exe() -> Path:
    venv_win = BACKEND_DIR / ".venv" / "Scripts" / "python.exe"
    if venv_win.exists():
        return venv_win
    venv_posix = BACKEND_DIR / ".venv" / "bin" / "python"
    if venv_posix.exists():
        return venv_posix
    return Path(sys.executable)


def _create_worker_copy(temp_root: Path) -> Path:
    """Copy backend source, tests, and config into an isolated temp workspace."""
    work_dir = temp_root / "backend_copy"
    shutil.copytree(
        BACKEND_DIR / "app",
        work_dir / "app",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    shutil.copytree(
        BACKEND_DIR / "tests",
        work_dir / "tests",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    for filename in ("pyproject.toml", ".env", ".env.example"):
        src = BACKEND_DIR / filename
        if src.exists():
            shutil.copy2(src, work_dir / filename)
    return work_dir


def _run_pytest(
    python_exe: Path,
    work_dir: Path,
    test_files: list[str],
    timeout_s: float,
) -> tuple[str, float]:
    """Run pytest against targeted test files and return ('passed'|'failed'|'timeout', duration)."""
    env = os.environ.copy()
    env["PYTHONPATH"] = str(work_dir)
    cmd = [
        str(python_exe),
        "-m",
        "pytest",
        "-p",
        "no:cacheprovider",
        "-p",
        "no:cov",
        "-q",
        "-x",
        "-o",
        "addopts=",
        *test_files,
    ]
    start = time.perf_counter()
    try:
        proc = subprocess.run(
            cmd,
            cwd=work_dir,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=timeout_s,
            check=False,
        )
        elapsed = time.perf_counter() - start
        return ("passed" if proc.returncode == 0 else "failed"), elapsed
    except subprocess.TimeoutExpired:
        return "timeout", time.perf_counter() - start


def _evaluate_chunk(
    args: tuple[list[MutantSpec], dict[str, list[str]], str, float],
) -> list[MutantResult]:
    mutants, target_tests, python_exe_str, timeout_s = args
    python_exe = Path(python_exe_str)
    results: list[MutantResult] = []

    with tempfile.TemporaryDirectory(prefix="mut_worker_") as tmp:
        work_dir = _create_worker_copy(Path(tmp))
        # Cache pristine file contents for fast restoration
        originals: dict[str, str] = {}
        for m in mutants:
            if m.module_path not in originals:
                originals[m.module_path] = (work_dir / m.module_path).read_text(encoding="utf-8")

        for m in mutants:
            target_file = work_dir / m.module_path
            target_file.write_text(m.mutated_source, encoding="utf-8")
            try:
                outcome, elapsed = _run_pytest(
                    python_exe, work_dir, target_tests[m.module_path], timeout_s
                )
            finally:
                target_file.write_text(originals[m.module_path], encoding="utf-8")

            if outcome == "failed":
                status = "killed"
            elif outcome == "timeout":
                status = "timeout"
            else:
                status = "survived"

            results.append(
                MutantResult(
                    mutant_id=m.mutant_id,
                    module_path=m.module_path,
                    line=m.line,
                    operator=m.operator,
                    description=m.description,
                    status=status,
                    duration_s=round(elapsed, 3),
                )
            )
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="Run AST mutation testing on backend modules.")
    parser.add_argument(
        "--module",
        action="append",
        help="Relative module path under backend/ (repeatable). Defaults to core suite.",
    )
    parser.add_argument("--workers", type=int, default=4, help="Parallel worker processes.")
    parser.add_argument(
        "--timeout", type=float, default=20.0, help="Per-mutant pytest timeout (s)."
    )
    parser.add_argument("--json-out", type=Path, help="Optional path to write JSON report.")
    parser.add_argument(
        "--dry-run", action="store_true", help="Only count mutants without running tests."
    )
    args = parser.parse_args()

    selected = (
        {m: DEFAULT_TARGETS[m] for m in args.module} if args.module else dict(DEFAULT_TARGETS)
    )
    python_exe = _find_python_exe()

    all_mutants: list[MutantSpec] = []
    next_id = 1
    for module_rel in selected:
        src = (BACKEND_DIR / module_rel).read_text(encoding="utf-8")
        mod_mutants = generate_mutants(src, module_rel, start_id=next_id)
        all_mutants.extend(mod_mutants)
        next_id += len(mod_mutants)
        print(f"Generated {len(mod_mutants):3d} mutants for {module_rel}")

    print(f"\nTotal mutants: {len(all_mutants)} (CPUs available: {os.cpu_count()})")
    if args.dry_run:
        return 0

    # Baseline check on all unique targeted test files before evaluating mutants
    all_tests = sorted({t for tests in selected.values() for t in tests})
    print(f"Running baseline tests ({len(all_tests)} files) with {python_exe}...")
    with tempfile.TemporaryDirectory(prefix="mut_base_") as tmp:
        base_dir = _create_worker_copy(Path(tmp))
        outcome, elapsed = _run_pytest(python_exe, base_dir, all_tests, timeout_s=120.0)
        if outcome != "passed":
            print(
                f"ERROR: Baseline tests did not pass (outcome={outcome}). Aborting.",
                file=sys.stderr,
            )
            return 2
    print(f"Baseline passed in {elapsed:.2f}s.\n")

    print(f"Evaluating {len(all_mutants)} mutants with {args.workers} workers...\n")

    # Distribute mutants round-robin so expensive modules balance across workers
    workers = max(1, min(args.workers, len(all_mutants) or 1))
    chunks: list[list[MutantSpec]] = [[] for _ in range(workers)]
    for i, mutant in enumerate(all_mutants):
        chunks[i % workers].append(mutant)

    all_results: list[MutantResult] = []
    start_all = time.perf_counter()
    if workers == 1:
        all_results.extend(_evaluate_chunk((chunks[0], selected, str(python_exe), args.timeout)))
    else:
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            futures = [
                pool.submit(_evaluate_chunk, (chunk, selected, str(python_exe), args.timeout))
                for chunk in chunks
                if chunk
            ]
            for fut in concurrent.futures.as_completed(futures):
                all_results.extend(fut.result())

    all_results.sort(key=lambda r: r.mutant_id)
    total_time = time.perf_counter() - start_all

    # Summarize per module and overall
    by_module: dict[str, list[MutantResult]] = {m: [] for m in selected}
    for res in all_results:
        by_module[res.module_path].append(res)

    print(f"{'Module':<38} {'Total':>6} {'Killed':>7} {'TimeO':>6} {'Surv':>6} {'Score':>8}")
    print("-" * 77)
    total_killed = 0
    total_timeout = 0
    total_survived = 0

    for mod, items in by_module.items():
        killed = sum(1 for r in items if r.status == "killed")
        timed_out = sum(1 for r in items if r.status == "timeout")
        survived = sum(1 for r in items if r.status == "survived")
        total = len(items)
        score = ((killed + timed_out) / total * 100.0) if total else 100.0
        total_killed += killed
        total_timeout += timed_out
        total_survived += survived
        print(f"{mod:<38} {total:>6} {killed:>7} {timed_out:>6} {survived:>6} {score:>7.1f}%")

    grand_total = len(all_results)
    grand_score = ((total_killed + total_timeout) / grand_total * 100.0) if grand_total else 100.0
    print("-" * 77)
    print(
        f"{'TOTAL':<38} {grand_total:>6} {total_killed:>7} {total_timeout:>6} "
        f"{total_survived:>6} {grand_score:>7.1f}%"
    )
    print(f"\nCompleted in {total_time:.1f}s.")

    survivors = [r for r in all_results if r.status == "survived"]
    if survivors:
        print(f"\nSurviving Mutants ({len(survivors)}):")
        for s in survivors:
            print(f"  #{s.mutant_id:04d} {s.module_path}:{s.line} [{s.operator}] {s.description}")

    if args.json_out:
        payload = {
            "total": grand_total,
            "killed": total_killed,
            "timeout": total_timeout,
            "survived": total_survived,
            "mutation_score": round(grand_score, 2),
            "duration_s": round(total_time, 2),
            "results": [asdict(r) for r in all_results],
        }
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
