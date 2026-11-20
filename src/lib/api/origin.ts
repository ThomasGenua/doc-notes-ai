// Public routes can use the origin without loading the authenticated API client.
export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
