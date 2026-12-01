import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/account/ResetPasswordForm";
import { PageSchema } from "@/components/PageSchema";

// The page behind the link in the "Reset password" email. (Not indexed: the My Account layout says so for every page under it.)
export const metadata: Metadata = {
  title: "Reset your password | Bhumi Blend Organics",
};

export default function ResetPasswordPage() {
  return (
    <>
      <PageSchema
        path="/my-account/reset-password"
        name="Reset your password"
        description="Choose a new password for your Bhumi Blend Organics account."
        crumbs={[
          { name: "My account", path: "/my-account" },
          { name: "Reset your password", path: "/my-account/reset-password" },
        ]}
      />
      {/* The token is read from the address in the browser, which needs a Suspense boundary while the page is prerendered. */}
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </>
  );
}
