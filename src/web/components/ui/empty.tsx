import * as React from "react"
import { cn } from "@/lib/utils.js"

/* The empty state of a list: a dashed box that says what is missing and what to do about it. */
function Empty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty"
      className={cn("max-w-[560px] rounded-lg border border-dashed border-line-strong bg-panel p-6 text-muted-foreground [&>[data-slot=empty-title]+p~p]:mt-2", className)}
      {...props}
    />
  )
}

function EmptyTitle({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="empty-title" className={cn("mb-1 text-[0.9375rem] font-semibold text-foreground", className)} {...props} />
}

export { Empty, EmptyTitle }
