"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { productImageAlt } from "@/data/imageAlt";
import type { SearchItem } from "@/lib/catalog";
import { MIN_SEARCH_LENGTH, searchProducts } from "@/lib/productSearch";

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
});

// Product search in the navbar: one small magnifier icon, right before Login (it takes the same
// size, colour and baseline as the other icons, so the navbar looks as it did). On phones it
// takes the heart's place in the row (Wishlist moved into My Account), so the logo stays centred.
// Clicking it drops a small panel under the navbar: type a product name or a
// category word ("hair", "face", "body", "combo") and the matching products are listed right
// there, on whatever page you are on. The products are filtered in the browser from the list the
// server sends (see lib/productSearch.ts); the panel hangs off the sticky <header>, like the
// phone menu does.

const iconClass = "h-6 w-6 md:h-5 md:w-5 lg:h-[22px] lg:w-[22px]";

function SearchIcon({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}

export function HeaderSearch({ items, disabled = false }: { items: SearchItem[]; disabled?: boolean }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const panelId = useId();

  const results = useMemo(() => searchProducts(items, query), [items, query]);
  const searching = query.trim().length >= MIN_SEARCH_LENGTH;

  // Tap or click anywhere else, or press Escape, to close the panel (the typed words stay).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label="Search products"
        title="Search"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        // Same box as the other navbar icons, first in the right-hand cluster (before the account
        // icon). On phones the heart is gone from the navbar, so the cluster is still three icons
        // wide and the logo stays centred. The navbar has no spare width at 768-798px (an extra
        // icon would push the menu off centre), so there it sits beside the logo (96px = the
        // logo's 24px margin + 64px + 8px).
        className="group inline-flex h-10 w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-sm text-black transition-colors duration-300 hover:text-[#C89B3C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89B3C] disabled:cursor-default md:w-auto md:max-[799px]:absolute md:max-[799px]:top-1/2 md:max-[799px]:left-[96px] md:max-[799px]:-translate-y-1/2"
      >
        <span className="grid place-items-center transition-transform duration-300 group-hover:-translate-y-0.5">
          <SearchIcon className={iconClass} />
        </span>
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="absolute inset-x-4 top-full mt-2 rounded-2xl bg-white shadow-[0_24px_48px_-20px_rgba(120,85,20,0.45)] ring-1 ring-[#ecdcb4] md:inset-x-auto md:right-[max(1.5rem,calc((100%_-_1290px)/2_+_1.5rem))] md:w-[420px]"
        >
          <form role="search" onSubmit={(event) => event.preventDefault()} className="p-3">
            <label htmlFor={inputId} className="sr-only">
              Search products
            </label>
            <div className="flex items-center gap-3 rounded-full border border-[#d9cfb8] bg-white px-4 transition-[border-color,box-shadow] duration-300 focus-within:border-brand-gold focus-within:shadow-[0_0_0_3px_rgba(206,142,34,0.18)]">
              <SearchIcon className="h-5 w-5 shrink-0 text-[#777]" />
              <input
                id={inputId}
                type="search"
                autoFocus
                value={query}
                placeholder="Search products"
                autoComplete="off"
                enterKeyHint="search"
                onChange={(event) => setQuery(event.target.value)}
                // Words typed last time are still there when the panel reopens: select them, so typing replaces them.
                onFocus={(event) => event.currentTarget.select()}
                className="h-11 w-full min-w-0 bg-transparent font-system text-[16px] text-[#222] placeholder:text-[#8a8a8a] focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    document.getElementById(inputId)?.focus();
                  }}
                  className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full text-[#777] transition-colors duration-300 hover:text-brand-gold-dark"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round">
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              )}
            </div>
          </form>

          {/* The matching products, scrolling inside the panel when there are many. */}
          {searching && (
            <div className="max-h-[min(65vh,520px)] overflow-y-auto border-t border-[#f1ead8]">
              <p className="sr-only" aria-live="polite">
                {results.length === 0 ? "No products found" : `${results.length} ${results.length === 1 ? "product" : "products"} found`}
              </p>
              {results.length === 0 ? (
                <p className="px-5 py-6 text-center font-system text-[15px] text-[#555]">No products found for “{query.trim()}”.</p>
              ) : (
                <ul className="divide-y divide-[#f1ead8]">
                  {results.map(({ slug, name, image, price, regularPrice, inStock }) => {
                    const onOffer = regularPrice !== undefined && regularPrice > price;
                    return (
                      <li key={slug}>
                        <Link
                          href={`/product/${slug}`}
                          onClick={() => setOpen(false)}
                          className="flex items-center gap-4 px-4 py-3 transition-colors duration-300 hover:bg-[#fdf8ea] focus-visible:bg-[#fdf8ea] focus-visible:outline-none"
                        >
                          <span className="relative block h-[72px] w-14 shrink-0 overflow-hidden rounded-lg bg-[#f6f1e4]">
                            <Image src={image} alt={productImageAlt(slug, name)} fill sizes="56px" className="object-cover" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-serif text-[16px] leading-snug text-[#222]">{name}</span>
                            <span className="mt-1 flex flex-wrap items-baseline gap-x-2 font-system text-[14px]">
                              {onOffer ? (
                                <>
                                  <del className="text-[13px] text-[#a3a3a3]">
                                    <span className="sr-only">Original price was </span>
                                    {rupees.format(regularPrice)}
                                  </del>
                                  <ins className="font-bold text-brand-gold-dark no-underline">
                                    <span className="sr-only">Current price is </span>
                                    {rupees.format(price)}
                                  </ins>
                                </>
                              ) : (
                                <span className="font-bold text-[#222]">{rupees.format(price)}</span>
                              )}
                              {inStock === false && <span className="text-[13px] text-[#777]">Sold out</span>}
                            </span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
