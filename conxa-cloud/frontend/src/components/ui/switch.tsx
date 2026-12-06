"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-white/10 bg-white/[0.08] p-0.5 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400/70 disabled:opacity-50 data-[state=checked]:bg-cyan-400/80",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-[18px] rounded-full bg-white transition-transform motion-reduce:transition-none data-[state=checked]:translate-x-5 data-[state=checked]:bg-black" />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
