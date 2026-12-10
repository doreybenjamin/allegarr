import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils.js"

/* A message in a box. note is information, warn asks for care, error is a refusal or a failure. */
const alertVariants = cva("rounded-md border px-3 py-2", {
  variants: {
    variant: {
      note: "border-accent-wash-line bg-accent-wash",
      warn: "border-warn-line bg-warn-wash",
      danger: "border-bad-line bg-bad-wash",
      error: "border-bad-line bg-bad-wash font-semibold text-bad-text",
    },
  },
  defaultVariants: { variant: "note" },
})

function Alert({ className, variant, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" className={cn(alertVariants({ variant }), className)} {...props} />
}

/* The same, as a paragraph: the form messages. */
function AlertText({ className, variant, ...props }: React.ComponentProps<"p"> & VariantProps<typeof alertVariants>) {
  return <p data-slot="alert" className={cn(alertVariants({ variant }), className)} {...props} />
}

export { Alert, AlertText, alertVariants }
