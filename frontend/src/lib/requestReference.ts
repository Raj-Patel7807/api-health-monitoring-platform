/** The API provides a request reference when the response headers are accessible. */
export function withRequestReference<T extends Error>(
    error: T,
    response: Response,
) {
    const requestId = response.headers?.get("X-Request-ID");
    return requestId ? Object.assign(error, { requestId }) : error;
}
