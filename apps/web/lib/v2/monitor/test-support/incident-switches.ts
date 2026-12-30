import type { IncidentSwitches } from '../incident-state-switch';

/**
 * `incidentSwitches` as it is once `V2_INCIDENT_ALERTS` may be read (see its comment). The tests of
 * what the switches gate stand it in for the shipped one, which is off whatever the variable says.
 */
export const connectedSwitches = (
  env: Readonly<Record<string, string | undefined>>,
): IncidentSwitches => ({
  env,
  // A getter, so a value changed while a request runs is seen by the check before its write.
  get alerts() {
    return env.V2_INCIDENT_ALERTS;
  },
});
