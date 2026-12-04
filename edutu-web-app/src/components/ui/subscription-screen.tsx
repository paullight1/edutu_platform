import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";

interface SubscriptionScreenProps {
  backgroundImageSrc: string;
  headerImageSrc: string;
  onClose: () => void;
  children: ReactNode;
}

export function SubscriptionScreen({ backgroundImageSrc, headerImageSrc, onClose, children }: SubscriptionScreenProps) {
  return (
    <main id="main-content" className="subscription-screen" aria-label="Edutu Premium plans"
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <header className="subscription-nav">
        <Link className="subscription-mark" to="/dashboard" aria-label="Edutu dashboard">
          <img src={headerImageSrc} width="32" height="32" alt="" />Edutu
        </Link>
        <button className="subscription-close" type="button" aria-label="Close premium plans" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <img className="subscription-cover" src={backgroundImageSrc} loading="eager" alt="" />
      <div className="subscription-sheet">
        {children}
      </div>
    </main>
  );
}

interface PricingOption {
  id: string;
  period: string;
  price: string;
  terms: string;
  regularPrice?: string;
  savings?: number;
}

export function SubscriptionOptions({ options, value, disabled, onChange }: {
  options: PricingOption[];
  value?: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const name = useId();
  return (
    <fieldset className="subscription-prices" disabled={disabled}>
      <legend>Billing period</legend>
      {options.map(option => (
        <label key={option.id} className="subscription-option">
          <input type="radio" name={name} value={option.id} checked={option.id === value}
            onChange={() => onChange(option.id)} />
          <span className="subscription-option-label">
            <span>{option.period}</span>
            <small>{option.terms}</small>
          </span>
          <span className="subscription-price">
            {option.regularPrice && <small><s aria-label={`Regular price ${option.regularPrice}`}>{option.regularPrice}</s> regular price</small>}
            {option.price}
            {option.savings && <small>Save {option.savings}%</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
