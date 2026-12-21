export type ResolvedTheme = 'light' | 'dark';
export declare function readHostTheme(): ResolvedTheme;
/**
 * Detects whether the embedding host already declares Scheme A CSS variables on :root.
 * When true, .torchlink-mount-root sets data-host-tokens="inherited" so host CSS variables
 * cascade live without being shadowed by fallback tokens.
 */
export declare function detectHostTokensInherited(): boolean;
/**
 * Passively observes host document.documentElement.dataset.theme (NEVER mutates host DOM).
 */
export declare function useResolvedHostTheme(controlledTheme?: ResolvedTheme): {
    resolvedTheme: ResolvedTheme;
    hostTokensInherited: boolean;
};
