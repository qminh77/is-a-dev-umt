import { brand } from "@/lib/brand";
import { Separator } from "@/components/ui/separator";

interface InvoiceFooterProps {
  companyName?: string;
  website?: string;
  paymentTerms?: string;
}

export function InvoiceFooter({
  companyName = brand.name,
  website = brand.url,
  paymentTerms = "Payment is due within 15 days.",
}: InvoiceFooterProps) {
  return (
    <div className="space-y-3 pt-4 print:pt-0">
      <Separator />
      <div className="space-y-1 text-center text-xs text-muted-foreground print:text-gray-500">
        <p>
          {companyName} &mdash; {website}
        </p>
        <p>{paymentTerms}</p>
      </div>
    </div>
  );
}
