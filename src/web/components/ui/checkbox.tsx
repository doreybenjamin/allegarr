import * as React from "react"
import { Checkbox as CheckboxPrimitive } from "@radix-ui/react-checkbox"
import { cn } from "@/lib/utils.js"

/* An 18px box in the primary colour with a check. The check is drawn here and shown from data-state, not with Radix's Indicator, which sets a
   style attribute. Inside a form Radix still adds a hidden input carrying one, set from script: tests/web/helpers.ts knows that case. */
function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive>) {
  return (
    <CheckboxPrimitive
      data-slot="checkbox"
      className={cn(
        "group/checkbox peer flex size-[1.125rem] shrink-0 cursor-pointer items-center justify-center rounded-[0.25rem] border border-input bg-card text-primary-foreground transition-colors outline-none data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-[var(--bad)]",
        className
      )}
      {...props}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className="hidden size-3.5 group-data-[state=checked]/checkbox:inline"
      >
        <path d="m5 12 5 5L20 7" />
      </svg>
    </CheckboxPrimitive>
  )
}

export { Checkbox }
