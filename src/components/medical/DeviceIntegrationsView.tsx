import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Bluetooth, Activity } from "lucide-react";

/**
 * Device and wearable integrations.
 *
 * This screen used to seed three "paired" devices belonging to named patients
 * and offer a Sync button that generated a week of blood pressure, glucose,
 * SpO2, weight and heart rate values with Math.random(), then reported them as
 * "Synced 7 readings from Dexcom" and charted them as a trend. No remote patient
 * monitoring integration exists anywhere in this codebase, so every reading a
 * physician saw here was invented in the browser and stored in localStorage
 * under a real patient's name. Vitals are titration evidence; they cannot be
 * fabricated. The seeds, the generator, the pairing form and the chart are gone
 * until there is a real device feed to render.
 */
export function DeviceIntegrationsView() {
  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Bluetooth className="w-6 h-6 text-primary" /> Device &amp; Wearable Integrations
        </h1>
        <p className="text-muted-foreground text-sm">
          Home BP cuffs, glucose meters, pulse oximeters, scales and wearables.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Activity className="w-4 h-4 text-muted-foreground" /> Device integration isn't connected yet
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            This system has no connection to Apple Health, Fitbit, Withings, Omron, Dexcom or
            any other device vendor, so there are no readings to pair, sync or trend here.
          </p>
          <p>
            Home readings a patient reports to you should be recorded in the chart the same way
            as any other measurement taken outside the clinic.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
