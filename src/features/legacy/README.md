# Legacy feature surface

GPTDoc V1 intentionally exposes only the consultation/documentation workflow listed in
`V1_ENABLED_VIEWS` in `src/lib/viewReadiness.ts`. The sidebar that offers it is
`src/components/medical/Sidebar.tsx`.

The other view components and their data models are preserved in their existing locations because
physically moving more than one hundred interconnected components would create import risk without
improving the runtime product. They remain lazy-loaded by `Index.tsx`, are absent from normal V1
navigation, and can be deliberately reintroduced through the central V1 registry after review.

This folder records the deprecation boundary; it is not a second navigation surface.
