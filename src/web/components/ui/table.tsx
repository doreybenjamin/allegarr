import * as React from "react"
import { cn } from "@/lib/utils.js"

/* A data table: hairline rows, a quiet header. Wrap it in a scrolling region when it can be wider than the page. */
function Table({ className, ...props }: React.ComponentProps<"table">) {
  return <table data-slot="table" className={cn("w-full border-collapse text-[0.84375rem]", className)} {...props} />
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={className} {...props} />
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn("[&_tr:last-child_td]:border-b-0", className)} {...props} />
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return <tr data-slot="table-row" className={className} {...props} />
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      scope="col"
      className={cn("border-b border-line bg-panel-head px-4 py-2.5 text-left text-xs font-semibold whitespace-nowrap text-text-dim", className)}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn("border-b border-row-line px-4 py-3 align-top", className)} {...props} />
}

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow }
