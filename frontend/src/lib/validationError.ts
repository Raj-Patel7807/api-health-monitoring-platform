/** Read both FastAPI's detail envelope and the platform's versioned validation envelope. */
export function validationError(data: unknown) {
    const record =
        data && typeof data === "object"
            ? (data as Record<string, unknown>)
            : {};
    const envelope =
        record.error && typeof record.error === "object"
            ? (record.error as Record<string, unknown>)
            : {};
    const clean = (value: unknown) =>
        typeof value === "string" ? value.replace(/^Value error,\s*/, "") : "";
    const details = envelope.details ?? record.detail;
    const fields: Partial<Record<string, string>> = Object.create(null);
    let message = clean(envelope.message) || clean(record.detail);
    if (Array.isArray(details)) {
        for (const item of details) {
            if (!Array.isArray(item?.loc)) continue;
            const field = item.loc.at(-1);
            const reason = clean(item.msg);
            if (typeof field === "string" && reason && !fields[field])
                fields[field] = reason;
        }
        message ||= "Request data is invalid.";
    }
    return {
        message,
        code: typeof envelope.code === "string" ? envelope.code : null,
        fields,
    };
}
