import API from "./api";

interface PaymentResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
interface CheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: PaymentResponse) => void;
  modal: { ondismiss: () => void };
  theme: { color: string };
}
declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => { open(): void };
  }
}

let loading: Promise<void> | undefined;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      const timer = window.setTimeout(() => fail(), 15000);
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        loading = undefined;
        reject(new Error("Unable to load checkout. Check your connection and try again."));
      };
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => {
        clearTimeout(timer);
        if (window.Razorpay) resolve();
        else fail();
      };
      script.onerror = fail;
      document.head.appendChild(script);
    });
  }
  return loading;
}

// false means the student dismissed checkout; failed attempts can be retried inside it.
export async function purchaseCourse(classroomId: string): Promise<boolean> {
  await loadCheckout();
  const { data } = await API.post("/payment/create-order", { classroomId });
  return new Promise((resolve, reject) => {
    let verifying = false;
    const checkout = new window.Razorpay!({
      key: data.keyId,
      amount: data.order.amount,
      currency: data.order.currency,
      order_id: data.order.id,
      name: "TutorAive",
      description: data.title,
      theme: { color: "#2563eb" },
      modal: { ondismiss: () => { if (!verifying) resolve(false); } },
      handler: async (response) => {
        verifying = true;
        try {
          await API.post("/payment/verify", response);
          resolve(true);
        } catch {
          reject(new Error("Payment confirmation is pending. If debited, do not pay again. Refresh your courses shortly; contact support if access does not appear."));
        }
      },
    });
    checkout.open();
  });
}
