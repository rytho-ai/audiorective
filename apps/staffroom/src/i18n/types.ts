/** English may pick a plural form from params.n (1 = one, anything else = other). */
export type Plural = { one: string; other: string };
/** A message: plain text with {param} placeholders, or (English only) plural forms. */
export type Message = string | Plural;
/** An area's English dictionary: must cover exactly the keys of its Traditional Chinese dictionary. */
export type Messages<Z> = { [K in keyof Z]: Message };
export type Params = Record<string, string | number>;
