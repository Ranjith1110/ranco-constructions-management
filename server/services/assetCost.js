// Deterministic equipment cost rules (one function, used by approval and by every report).
//
//   hours_worked  = productive / billable hours entered on the usage log. Idle and breakdown hours are recorded
//                   for reporting only and are NEVER subtracted from hours_worked (no double deduction).
//   Owned         : no rental. Cost = actual fuel cost (fuel and maintenance are the real operating costs).
//                   The purchase price is never charged to a project and no depreciation is invented.
//   Rented/Leased : by the rental unit snapshotted on the deployment:
//       hour  -> rate x min(hours, included_hours) + overtime_hours x (overtime_rate or rate)
//       day   -> rate for a day with hours_worked > 0 + overtime_hours x (overtime_rate or 0)
//       fixed -> 0 per usage log (a fixed-period rental is a fixed charge paid outside the usage logs);
//                overtime_hours x (overtime_rate or 0) still applies
//       overtime_hours = hours above included_hours (only when included_hours is set)
//   Fuel          : if the rental includes fuel, the fuel charge is 0 (litres are still kept); otherwise actual fuel cost.
// Money is calculated in integer paise.
const paise = (value) => Math.round(Number(value ?? 0) * 100);

export function usageCost(terms, { hours, fuelCost }) {
    const rented = terms.ownership !== 'owned';
    const worked = Math.round(Number(hours ?? 0) * 100); // hundredths of an hour
    const included = (terms.included_hours ?? null) === null ? null : Math.round(Number(terms.included_hours) * 100);
    const overtime = rented && included !== null ? Math.max(worked - included, 0) : 0;
    const rate = paise(terms.rental_rate);
    const otRate = (terms.overtime_rate ?? null) === null ? null : paise(terms.overtime_rate);
    let rental = 0;
    if (rented && worked > 0) {
        if (terms.rental_unit === 'hour') rental = Math.round(((worked - overtime) * rate) / 100) + Math.round((overtime * (otRate ?? rate)) / 100);
        else if (terms.rental_unit === 'day') rental = rate + Math.round((overtime * (otRate ?? 0)) / 100);
        else if (terms.rental_unit === 'fixed') rental = Math.round((overtime * (otRate ?? 0)) / 100);
    }
    const fuel = rented && terms.fuel_included ? 0 : paise(fuelCost);
    return { overtime_hours: overtime / 100, rental_cost: rental / 100, fuel_charge: fuel / 100, total_cost: (rental + fuel) / 100 };
}
