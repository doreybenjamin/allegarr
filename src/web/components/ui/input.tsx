import * as React from "react"
import { cn } from "@/lib/utils.js"

/* Sized to DESIGN.md: 32px minimum, 8px radius, 0.8125rem text. The page-wide :focus-visible outline stays the focus indicator. */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "min-h-8 w-full min-w-0 max-narrow:min-h-11 rounded-md border border-input bg-card px-2.5 text-[0.8125rem] text-foreground caret-ring transition-colors outline-none selection:bg-primary selection:text-primary-foreground placeholder:text-[var(--text-dim)] hover:border-muted-foreground focus-visible:border-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-[var(--bad)]",
        className
      )}
      {...props}
    />
  )
}

export { Input }
