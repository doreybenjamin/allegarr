import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils.js"

/* A native <meter>: the width of the fill is the platform's, because the CSP forbids a width set in a style attribute.
   The pseudo-elements take the shorthand `background`, which also clears the browser's own gradient. */
const meterVariants = cva(
  "block h-1.5 w-full appearance-none overflow-hidden rounded-xs border-0 bg-track [&::-webkit-meter-bar]:h-1.5 [&::-webkit-meter-bar]:rounded-xs [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:[background:var(--track)]",
  {
    variants: {
      tone: {
        muted: "[&::-moz-meter-bar]:[background:var(--text-muted)] [&::-webkit-meter-optimum-value]:[background:var(--text-muted)]",
        ok: "[&::-moz-meter-bar]:[background:var(--ok-fill)] [&::-webkit-meter-optimum-value]:[background:var(--ok-fill)]",
        bad: "[&::-moz-meter-bar]:[background:var(--bad-fill)] [&::-webkit-meter-optimum-value]:[background:var(--bad-fill)]",
        film: "[&::-moz-meter-bar]:[background:var(--kind-film)] [&::-webkit-meter-optimum-value]:[background:var(--kind-film)]",
        series: "[&::-moz-meter-bar]:[background:var(--kind-series)] [&::-webkit-meter-optimum-value]:[background:var(--kind-series)]",
      },
    },
    defaultVariants: { tone: "muted" },
  }
)

function Meter({ className, tone, ...props }: React.ComponentProps<"meter"> & VariantProps<typeof meterVariants>) {
  return <meter data-slot="meter" className={cn(meterVariants({ tone }), className)} {...props} />
}

export { Meter }
