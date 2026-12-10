import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils.js"
import { Slot } from "@radix-ui/react-slot"

/* Matches the old .btn of base.css: 30px minimum (28px for sm), 8px radius, 0.8125rem text. On a narrow screen library-responsive.css grows every [data-slot=button] to a 44px touch target. The page-wide :focus-visible outline is the focus indicator.
   Only the variants the screens use: default is the blue action, secondary the quiet grey one, ghost the borderless one. */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border text-[0.8125rem] leading-tight font-medium whitespace-nowrap no-underline transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-55 max-narrow:min-h-11",
  {
    variants: {
      variant: {
        default:
          "border-primary bg-primary text-primary-foreground hover:not-disabled:border-[var(--primary-hover)] hover:not-disabled:bg-[var(--primary-hover)]",
        secondary:
          "border-[var(--line-strong)] bg-secondary text-foreground hover:not-disabled:bg-[var(--panel-raised-hover)]",
        ghost:
          "border-transparent bg-transparent text-muted-foreground hover:not-disabled:bg-muted hover:not-disabled:text-foreground",
      },
      size: {
        default: "min-h-[1.875rem] px-3 py-1",
        sm: "min-h-7 px-2 py-0.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
