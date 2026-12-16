/**
 * El equipo del negocio (para elegir el vendedor de una venta): los usuarios
 * dependientes con un rol de trabajo en InOut, sin los clientes. Solo sale lo
 * necesario para mostrarlos (id, nombre y rol), nunca documento ni contacto.
 */
export interface TeamMember { id: string; name: string; role: string | null }

const CLIENT_ROLES = new Set(['clienteinout']);
const ROLE_LABELS: Record<string, string> = {
  admininout: 'Administrador', operatorinout: 'Operador', viewerinout: 'Consulta', kitcheninout: 'Cocina', cocinainout: 'Cocina',
};

export function teamFromDependents(deps: any[] | null | undefined): TeamMember[] {
  const out = new Map<string, TeamMember>();
  for (const d of deps || []) {
    if (!d?.userId || d.isActive === false) continue;
    const roles: string[] = (d.roles || []).map((r: any) => String(r?.name || '').toLowerCase()).filter(Boolean);
    const staff = roles.find((r) => !CLIENT_ROLES.has(r));
    if (!staff) continue;
    const name = String(d.businessName || [d.firstName, d.firstSurname].filter(Boolean).join(' ') || d.email || 'Usuario').trim().slice(0, 150);
    out.set(String(d.userId), { id: String(d.userId), name, role: ROLE_LABELS[staff] || null });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
