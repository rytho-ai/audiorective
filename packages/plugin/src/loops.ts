/** The first loop among directed edges, as the names along it with the first repeated at the end, or undefined. */
export function loopIn(edges: readonly (readonly [string, string])[]): string[] | undefined {
  const done = new Set<string>();
  const walk = (n: string, path: string[]): string[] | undefined => {
    const i = path.indexOf(n);
    if (i >= 0) return [...path.slice(i), n];
    if (done.has(n)) return undefined;
    for (const [a, b] of edges)
      if (a === n) {
        const loop = walk(b, [...path, n]);
        if (loop) return loop;
      }
    done.add(n);
    return undefined;
  };
  for (const [a] of edges) {
    const loop = walk(a, []);
    if (loop) return loop;
  }
  return undefined;
}
