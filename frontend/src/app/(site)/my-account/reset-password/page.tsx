import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/account/ResetPasswordForm";

// The page behind the link in the "Reset password" email. (Not indexed: the My Account layout says so for every page under it.)
export const metadata: Metadata = {
  title: "Reset your password | Bhumi Blend Organics",
};

export default function ResetPasswordPage() {
  // The token is read from the address in the browser, which needs a Suspense boundary while the page is prerendered.
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}
