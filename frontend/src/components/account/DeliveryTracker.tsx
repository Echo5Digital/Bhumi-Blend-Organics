import { Fragment } from "react";

const STEPS = ["Order Confirmed", "Shipped", "Delivered"] as const;

// The delivery tracker on an order in My Account: three steps joined by a line, the first `done` of them
// ticked in green (Order Confirmed once it is paid, Shipped, Delivered), the rest still empty. The labels
// sit under the circles and the lines run between the labels, as in the design it follows.
export function DeliveryTracker({ done }: { done: 1 | 2 | 3 }) {
  return (
    <ol aria-label="Delivery progress" className="flex items-start font-system">
      {STEPS.map((name, index) => {
        const complete = index < done;
        return (
          <Fragment key={name}>
            <li aria-current={index === done - 1 ? "step" : undefined} className="flex shrink-0 flex-col items-center gap-2">
              {complete ? (
                <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full bg-[#1faa59] text-white ring-4 ring-[#1faa59]/15">
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                </span>
              ) : (
                <span aria-hidden="true" className="h-7 w-7 rounded-full border-2 border-[#d9d9d9] bg-white" />
              )}
              {/* Narrower than 1024px the panel is slim (phones, and tablets with the account menu beside it): the labels
                  are a little smaller and "Order Confirmed" wraps onto two lines, which leaves the lines room to show. */}
              <span className={`max-w-[4.75rem] text-center text-[12.5px] leading-tight font-bold max-[340px]:max-w-[3.75rem] max-[340px]:text-[11px] lg:max-w-none lg:text-[14px] lg:whitespace-nowrap ${complete ? "text-black" : "text-[#8a8a8a]"}`}>
                {name}
                <span className="sr-only">{complete ? " (done)" : " (not yet)"}</span>
              </span>
            </li>
            {index < STEPS.length - 1 && (
              // the line to the next step is green once that step is reached
              <li aria-hidden="true" className={`mx-1 mt-[13px] h-0.5 min-w-3 flex-1 max-[340px]:mx-0.5 max-[340px]:min-w-1.5 ${index + 1 < done ? "bg-[#1faa59]" : "bg-[#e3e3e3]"}`} />
            )}
          </Fragment>
        );
      })}
    </ol>
  );
}
