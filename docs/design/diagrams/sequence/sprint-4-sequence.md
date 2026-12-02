# Sprint 4 — Sequence Diagram (RBAC Role Update & Consolidated Dashboard Load)

```mermaid
sequenceDiagram
    autonumber
    actor User as Authenticated User
    participant API as FastAPI Router <<boundary>>
    participant RBAC as RBACDependency <<control>>
    participant TeamSvc as TeamService <<service>>
    participant DashSvc as DashboardService <<service>>
    participant DB as PostgreSQL <<database>>

    rect rgb(60, 65, 75)
        Note over User,DB: Flow A: RBAC Role Update
        User->>API: PATCH /api/v1/team/members/{user_id}/role (role="operator")
        API->>RBAC: get_team_context() & require_role([TeamRole.admin])
        RBAC->>DB: SELECT role FROM team_memberships WHERE user_id = current_user.id
        DB-->>RBAC: TeamRole.admin
        alt role != TeamRole.admin
            RBAC-->>API: raise HTTP 403 Forbidden
            API-->>User: 403 Forbidden
        else role == TeamRole.admin
            RBAC-->>API: TeamContext(role=admin)
            API->>TeamSvc: update_member_role(db, team_id, target_user_id, new_role)
            TeamSvc->>DB: SELECT id FROM team_memberships WHERE team_id=id AND role='admin' FOR UPDATE
            DB-->>TeamSvc: admin_rows (count = 2)
            alt demoting last remaining admin
                TeamSvc-->>API: raise HTTP 400 Bad Request
                API-->>User: 400 Bad Request
            else safe to update
                TeamSvc->>DB: UPDATE team_memberships SET role='operator' WHERE user_id=target_user_id
                DB-->>TeamSvc: updated row
                TeamSvc-->>API: TeamMemberResponse
                API-->>User: 200 OK
            end
        end
    end

    rect rgb(50, 60, 55)
        Note over User,DB: Flow B: Consolidated Single-Query Dashboard Load
        User->>API: GET /api/v1/dashboard
        API->>RBAC: require_role([admin, operator, read_only])
        RBAC-->>API: TeamContext
        API->>DashSvc: get_dashboard(db, team_id)
        DashSvc->>DB: Single query joining monitors, latest HealthCheckResult, & open Incident
        DB-->>DashSvc: partition-bounded rows
        DashSvc->>DashSvc: derive_monitor_status() & aggregate DashboardSummary
        DashSvc-->>API: DashboardResponse
        API-->>User: 200 OK (DashboardResponse)
    end
```
