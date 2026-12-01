import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { CategoryMenu } from "@/components/CategoryMenu";
import { HeaderActions } from "@/components/HeaderActions";
import { HeaderSearch } from "@/components/HeaderSearch";
import { HeaderSearchSection } from "@/components/HeaderSearchSection";
import { HomeLink } from "@/components/HomeLink";
import { MobileMenu } from "@/components/MobileMenu";
import { navLinkClass } from "@/components/navLinkClass";
import { getMenuCategories } from "@/lib/catalog";

// The two menus list the categories made in the admin after the built-in ones. They load
// behind <Suspense> (the menus show without them meanwhile; the extras sit in closed panels,
// so nothing visibly changes) and never fail: no backend just means no extra links.
async function CategoryMenuWithMore() {
  const { more, photos } = await getMenuCategories();
  return <CategoryMenu more={more} photos={photos} />;
}
async function MobileMenuWithMore() {
  return <MobileMenu more={(await getMenuCategories()).more} />;
}

// Nav links point at "/#section" (not just "#section") so they still land on
// the homepage section when clicked from any other page.
export function Header() {
  return (
    <header className="sticky top-0 z-50 border-b border-[#eee] bg-white">
      {/* Desktop: logo | centred nav | login, wishlist, cart. Phones (<768px):
          hamburger | centred logo | the same three icons. 3 columns either way
          so the middle item sits on the page centre. */}
      <div className="mx-auto grid max-w-[1290px] grid-cols-[1fr_auto_1fr] items-center px-6">
        <Suspense fallback={<MobileMenu />}>
          <MobileMenuWithMore />
        </Suspense>

        <HomeLink
          aria-label="Bhumi Blend Organics – home"
          className="col-start-2 justify-self-center pt-[13px] pb-[19px] md:col-start-1 md:justify-self-start md:py-2 lg:pt-[13px] lg:pb-[19px]"
        >
          <Image
            src="/bb_logo_.png"
            alt="Bhumi Blend Organics logo – best natural skincare brand India"
            width={100}
            height={96}
            loading="eager"
            className="h-auto w-[100px] md:w-16 lg:w-[100px]"
          />
        </HomeLink>

        {/* `relative` so the Category dropdown can sit right under the nav. */}
        <nav
          aria-label="Primary"
          className="relative col-start-2 hidden items-center md:flex"
        >
          <HomeLink className={navLinkClass}>Home</HomeLink>
          <Link href="/shop" className={navLinkClass}>
            Shop
          </Link>
          <Suspense fallback={<CategoryMenu />}>
            <CategoryMenuWithMore />
          </Suspense>
          <Link href="/product-category/combo" className={navLinkClass}>
            Combo
          </Link>
          <Link href="/blog" className={navLinkClass}>
            Blog
          </Link>
          <Link href="/contact-us" className={navLinkClass}>
            Contact Us
          </Link>
        </nav>

        {/* Login · Wishlist · Cart (icons only below 1280px, phones included). */}
        {/* The search icon (before Login) loads its product list behind <Suspense>; until then the
            same icon shows, switched off, so nothing moves. */}
        <HeaderActions
          search={
            <Suspense fallback={<HeaderSearch items={[]} disabled />}>
              <HeaderSearchSection />
            </Suspense>
          }
        />
      </div>
    </header>
  );
}
