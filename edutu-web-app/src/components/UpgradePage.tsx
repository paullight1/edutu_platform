import { Link, useNavigate } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import Seo from "./Seo";
import PlanPicker from "../features/feature-access/PlanPicker";
import { usePaywall } from "../hooks/usePaywall";
import { SubscriptionScreen } from "./ui/subscription-screen";
import "./upgradePage.css";

const faqs = [
  {
    question: "What can I do with a paid plan?",
    answer:
      "Paid tiers include AI Coach, CV and cover letter support, opportunity fit insights, Copilot, document tools and preparation plans. Usage allowances depend on your tier.",
  },
  {
    question: "How do Lite, Pro and Scholar compare?",
    answer:
      "Each tier includes the preparation tools. The main differences are daily AI messages, voice minutes and action credits. Choose a tier to see its allowances.",
  },
  {
    question: "Will I be charged again?",
    answer:
      "Check the terms next to the price. Recurring products renew on the stated schedule. One-time passes do not renew automatically. You can review existing payments and manage eligible subscriptions from your wallet.",
  },
  {
    question: "When does my access begin?",
    answer:
      "We activate your access after the payment provider confirms the payment to Edutu. If confirmation is pending, you can check the status in your wallet.",
  },
  {
    question: "Can I use my plan on web and mobile?",
    answer:
      "Yes. Sign in with the same Edutu account on both to use your active plan.",
  },
  {
    question: "Can I still use Edutu for free?",
    answer:
      "Yes. You can browse and search opportunities without paying. Paid plans unlock additional AI guidance and preparation tools.",
  },
];

export default function UpgradePage() {
  const { billing } = usePaywall();
  const navigate = useNavigate();
  const close = () => navigate("/app/opportunities", { replace: true });
  return (
    <div className="upgrade-page min-h-screen">
      <Seo
        title="Edutu plans — prepare your next application"
        description="Choose Lite, Pro or Scholar for tier-specific daily AI Coach, voice and application-preparation allowances, plus CV, document and opportunity-fit tools. Browse opportunities free; payment terms are confirmed before secure checkout."
      />
      <SubscriptionScreen
        backgroundImageSrc="/mentor/hero-application-review.jpg"
        headerImageSrc="/edutu-logo-mark-small.webp"
        onClose={close}
      >
        {billing && billing.planTier !== "none" && (
          <p className="subscription-current">
            Current plan: <span className="capitalize">{billing.planTier}</span>
            {" · "}<Link to="/app/wallet">Manage in wallet</Link>
          </p>
        )}
        <PlanPicker compact docked />
        <section className="subscription-help" aria-labelledby="payment-questions">
          <h2 id="payment-questions">Plan and payment questions</h2>
          {faqs.map(({ question, answer }) => (
            <details key={question}>
              <summary>{question}<ChevronDown size={15} aria-hidden="true" /></summary>
              <p>{answer}</p>
            </details>
          ))}
          <Link to="/help">Visit the help center</Link>
        </section>
      </SubscriptionScreen>
    </div>
  );
}
