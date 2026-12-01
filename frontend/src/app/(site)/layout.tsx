import type { Metadata } from "next";
import { Playfair_Display } from "next/font/google";
import { CartToast } from "@/components/CartToast";
import { Header } from "@/components/Header";
import { SITE_URL } from "@/lib/site";
import "./globals.css";

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
});

export const metadata: Metadata = {
  // The shop's real address (https://www.bhumiblend.com unless NEXT_PUBLIC_SITE_URL says otherwise).
  metadataBase: new URL(SITE_URL),
  // "./" means "this page's own address": every page tells search engines that its canonical (main)
  // URL is itself on the live domain, without a query string or a trailing slash, e.g.
  // https://www.bhumiblend.com/product/best-ayurvedic-hair-oil. A page that sets its own
  // `alternates` replaces this; none does today.
  alternates: { canonical: "./" },
  title: "Bhumi Blend | Ayurvedic Organic Skin Care Products",
  description:
    "Shop Bhumi Blend for authentic Kerala Ayurvedic beauty products, including herbal hair oils, natural shampoos, aloe vera gel and saffron face creams.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${playfair.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <Header />
        {children}
        <CartToast />
      </body>
    </html>
  );
}
