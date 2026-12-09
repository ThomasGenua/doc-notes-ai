import { useCountry } from '@/hooks/useCountry';
import { REGIONAL_CONFIGS, type Country } from '@/lib/regionalConfigs';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Check } from 'lucide-react';

const COUNTRIES: Country[] = ['US', 'CA', 'GB', 'EU'];

export function CountrySelector() {
  const { country, setCountry, config } = useCountry();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-sm">
          <span className="text-base">{config.flag}</span>
          <span className="truncate">{config.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {COUNTRIES.map((c) => {
          const cfg = REGIONAL_CONFIGS[c];
          return (
            <DropdownMenuItem
              key={c}
              onClick={() => setCountry(c)}
              className="flex items-center gap-2"
            >
              <span className="text-base">{cfg.flag}</span>
              <span className="flex-1">{cfg.label}</span>
              {country === c && <Check className="w-4 h-4 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
