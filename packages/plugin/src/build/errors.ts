/** A module that has no C version, or a kernel that uses something the converter does not know. The message names the module and the place. */
export class KernelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KernelError";
  }
}
