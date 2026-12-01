import { OrdersView } from "@/components/account/OrdersView";
import { PageSchema } from "@/components/PageSchema";

export default function OrdersPage() {
  return (
    <>
      <PageSchema
        path="/my-account/orders"
        name="Orders"
        description="Your Bhumi Blend Organics orders and their status."
        crumbs={[
          { name: "My account", path: "/my-account" },
          { name: "Orders", path: "/my-account/orders" },
        ]}
      />
      <OrdersView />
    </>
  );
}
