import { toast } from "sonner";

export function notifyError(error: unknown) {
  const errMsg =
    (typeof error === "object" && error !== null && "response" in error
      ? (error.response as { data?: { message?: string } })?.data?.message
      : undefined) ||
    (error instanceof Error ? error.message : undefined) ||
    "Something went wrong";
  toast.error(errMsg);
}
