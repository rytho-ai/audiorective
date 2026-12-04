/** A one-line toast at the bottom centre. Shared by the session and record views; it is the same toast as everywhere else. */
import { toast as baseToast } from "../../io/toast";

export function toast(message: string, ms = 3600): void {
  baseToast(message, "info", ms);
}
