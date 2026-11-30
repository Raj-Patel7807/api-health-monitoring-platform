import { apiBase } from "./apiBase";

export async function getHealth(): Promise<{ status: string }> {
    const response = await fetch(`${apiBase}/health`);
    if (!response.ok) {
        throw new Error("The API is unavailable.");
    }
    return response.json() as Promise<{ status: string }>;
}
