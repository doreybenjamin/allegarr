import * as React from "react"
import { Root, Thumb } from "@radix-ui/react-switch"
import { cn } from "@/lib/utils.js"

/* The on/off filter: a 28x16 pill, grey when off and the state green when on. Same note as Checkbox about the hidden form input. */
function Switch({ className, ...props }: React.ComponentProps<typeof Root>) {
  return (
    <Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border-0 p-0.5 transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-[var(--ok)] data-[state=unchecked]:bg-[var(--line-strong)]",
        className
      )}
      {...props}
    >
      <Thumb
        data-slot="switch-thumb"
        className="pointer-events-none size-3 rounded-full bg-foreground transition-transform data-[state=checked]:translate-x-3 data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-0"
      />
    </Root>
  )
}

export { Switch }
