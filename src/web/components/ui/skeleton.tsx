import * as React from "react"
import { cn } from "@/lib/utils.js"

/* A quiet placeholder block for what is still loading. It breathes unless the user asked for less motion. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden="true" className={cn("rounded-xs bg-track motion-safe:animate-pulse", className)} {...props} />
}

export { Skeleton }
