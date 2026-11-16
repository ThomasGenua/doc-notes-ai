import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/hooks/useLanguage";

export const LanguageToggle = ({ className }: { className?: string }) => {
  const { language, setLanguage } = useLanguage();
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      onClick={() => setLanguage(language === "en" ? "fr" : "en")}
      aria-label="Toggle language"
    >
      <Languages className="w-4 h-4 mr-1.5" />
      {language === "en" ? "FR" : "EN"}
    </Button>
  );
};
