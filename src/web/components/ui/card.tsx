import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils.js"

const cardVariants = cva("rounded-lg border border-line bg-panel", {
  variants: {
    /* panel: a settings panel, 720px at most. block: a block of a page, full width, with its own rhythm. */
    variant: {
      panel: "max-w-[720px] p-6 max-narrow:p-4",
      block: "mb-3 px-4 pt-4 pb-4 max-narrow:mb-8",
    },
  },
  defaultVariants: { variant: "panel" },
})

function Card({ className, variant, ...props }: React.ComponentProps<"section"> & VariantProps<typeof cardVariants>) {
  return <section data-slot="card" className={cn(cardVariants({ variant }), className)} {...props} />
}

/* The title row of a block, with an action on the right. */
function BlockHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="block-header" className={cn("mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2", className)} {...props} />
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("mb-4 flex items-center justify-between gap-3", className)} {...props} />
}

function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="card-title" className={cn("text-[1.25rem] leading-[1.2] font-normal tracking-[-0.03em]", className)} {...props} />
}

/* A smaller heading inside a card, for one item of a list. */
function CardSubtitle({ className, ...props }: React.ComponentProps<"h3">) {
  return <h3 data-slot="card-subtitle" className={cn("mb-1 text-base font-normal tracking-[-0.02em]", className)} {...props} />
}

/* What a connected service lets the app read, under the form above it. */
function CardSection({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-section" className={cn("mt-6 border-t border-line pt-4", className)} {...props} />
}

export { BlockHeader, Card, CardHeader, CardSection, CardSubtitle, CardTitle }
