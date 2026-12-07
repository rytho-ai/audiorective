/** Escapes text for HTML (menus here are built from template strings, so every name that is not ours goes through this). */
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
