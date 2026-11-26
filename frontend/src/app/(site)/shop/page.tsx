import type { Metadata } from "next";
import Image from "next/image";
import { Suspense } from "react";
import { Footer } from "@/components/Footer";
import { PageSchema } from "@/components/PageSchema";
import { PageSkeleton } from "@/components/PageSkeleton";
import { ShopProducts } from "@/components/ShopProducts";
import { getCatalogue } from "@/lib/catalog";
import { itemListId, itemListNode, productListItems } from "@/lib/schema";

export const metadata: Metadata = {
  title: "Shop - Bhumi Blend Organics",
  description: "Products Archive - Bhumi Blend Organics",
};

// The products are read behind <Suspense> so a cold cache never blocks the page
// (the banner above them shows straight away).
async function ShopGrid() {
  const products = await getCatalogue();
  return (
    <>
      <PageSchema
        path="/shop"
        name="Shop"
        description="Discover the complete Bhumi Blend Organics collection — crafted with nature, powered by Ayurveda."
        type="CollectionPage"
        image="/shop-banner-copy-1.jpg"
        crumbs={[{ name: "Shop", path: "/shop" }]}
        mainEntity={itemListId("/shop")}
        nodes={[itemListNode("/shop", productListItems(products))]}
      />
      <ShopProducts products={products} />
    </>
  );
}

export default function ShopPage() {
  return (
    <>
      <main>
        {/* Banner: the picture is the background; title and intro sit over its
            plain middle, clear of the jar (left) and the model (right). */}
        <section className="relative isolate h-[270px] overflow-hidden bg-[#4a3b36] md:h-[400px]">
          <Image
            src="/shop-banner-copy-1.jpg"
            alt="Shop the best natural skincare brand India: a jar of Bhumi Blend Pure Aloe Healing Gel in swirls of brown satin beside a smiling woman with curly hair"
            fill
            priority
            sizes="100vw"
            className="-z-10 object-cover object-center"
          />
          <div className="mx-auto flex h-full max-w-[1330px] flex-col items-center px-6 pt-[62px] text-center text-white md:pt-[92px]">
            <h1 className="font-serif text-[28px] leading-none font-bold tracking-[0.5px] uppercase md:text-[36px]">
              Products
            </h1>
            <p className="mt-10 max-w-[300px] font-system text-[15px] leading-relaxed md:mt-[72px] md:max-w-[470px] md:text-[18px] md:leading-[27px]">
              Discover the complete Bhumi Blend Organics collection — crafted with nature,
              powered by Ayurveda.
            </p>
          </div>
        </section>

        <Suspense fallback={<PageSkeleton className="h-[720px]" />}>
          <ShopGrid />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}
