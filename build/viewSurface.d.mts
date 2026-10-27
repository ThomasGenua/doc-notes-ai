export interface RegisteredView { key: string; status: string; component: string }
export interface ViewRegistry { views: RegisteredView[]; v1: string[] }
export const REGISTRY: string;
export function viewRegistry(source?: string): ViewRegistry;
export function viewSurface(options?: { legacy?: boolean }, registry?: ViewRegistry): { shipped: string[]; stripped: string[] };
