import * as React from "react"
import { cn } from "@/lib/utils.js"

/* A native <select>, drawn like Input: the platform list stays, so the keyboard and the touch picker work as they always did. */
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "min-h-8 rounded-md border border-input bg-card px-2.5 text-body text-foreground accent-accent outline-none hover:border-muted-foreground focus-visible:border-accent focus-visible:outline-offset-0 max-narrow:min-h-11",
        className
      )}
      {...props}
    />
  )
}

export { NativeSelect }
