import * as React from "react"
import { Content, List, Root, Trigger } from "@radix-ui/react-tabs"
import { cn } from "@/lib/utils.js"

/* Tabs as pill filters: plain text, the selected one filled with the filter colour. Radix gives the arrow, Home and End keys and the aria wiring. */
function Tabs(props: React.ComponentProps<typeof Root>) {
  return <Root data-slot="tabs" className="flex flex-col gap-4" {...props} />
}

function TabsList({ className, ...props }: React.ComponentProps<typeof List>) {
  return (
    <List
      data-slot="tabs-list"
      className={cn("flex w-fit max-w-full gap-1 overflow-x-auto", className)}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof Trigger>) {
  return (
    <Trigger
      data-slot="tabs-trigger"
      className={cn(
        "inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-3 text-xs font-medium whitespace-nowrap text-foreground transition-colors outline-none hover:bg-muted focus-visible:outline-offset-[-2px] data-[state=active]:bg-[var(--filter)] data-[state=active]:text-[var(--on-filter)]",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof Content>) {
  return <Content data-slot="tabs-content" className={cn("flex flex-col gap-5", className)} {...props} />
}

export { Tabs, TabsContent, TabsList, TabsTrigger }
