import { Types } from "mongoose";
import { Customer } from "../models/Customer.js";

/** How many addresses one shopper can keep. */
export const MAX_ADDRESSES = 10;

/**
 * Before the address list, a customer had one `addresses.shipping` and one `addresses.billing`. Run when the server
 * starts: each customer who saved either gets them copied into their list (a billing address identical to the
 * shipping one is not copied twice). Safe to run again and again: it only touches customers who have no list yet,
 * it adds the list, and it never changes or removes the old fields. Returns how many customers it moved.
 */
export async function adoptLegacyAddresses(): Promise<number> {
  // Two ids are enough: an id only has to be different from the others in the same customer's list.
  const shippingId = new Types.ObjectId();
  const billingId = new Types.ObjectId();
  const shipping = "$addresses.shipping";
  const billing = "$addresses.billing";
  const isAddress = (field: string) => ({ $eq: [{ $type: field }, "object"] });

  const result = await Customer.collection.updateMany(
    { addressBook: { $exists: false }, $or: [{ "addresses.shipping": { $type: "object" } }, { "addresses.billing": { $type: "object" } }] },
    [
      {
        $set: {
          addressBook: {
            $filter: {
              input: [
                { $cond: [isAddress(shipping), { $mergeObjects: [shipping, { _id: shippingId }] }, null] },
                { $cond: [{ $and: [isAddress(billing), { $ne: [billing, shipping] }] }, { $mergeObjects: [billing, { _id: billingId }] }, null] },
              ],
              cond: { $ne: ["$$this", null] },
            },
          },
        },
      },
    ],
  );
  return result.modifiedCount;
}
