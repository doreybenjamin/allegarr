import * as React from "react"
import { cn } from "@/lib/utils.js"

/* A native <progress>, for the same reason as Meter: no style attribute under the CSP. */
function Progress({ className, ...props }: React.ComponentProps<"progress">) {
  return (
    <progress
      data-slot="progress"
      className={cn(
        "block h-1.5 w-full appearance-none overflow-hidden rounded-xs border-0 bg-track [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-track [&::-webkit-progress-value]:bg-accent",
        className
      )}
      {...props}
    />
  )
}

export { Progress }
