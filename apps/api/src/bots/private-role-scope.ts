export function permitsPrivateAppointment(roleId: string) {
  return roleId !== "ROLE-009" && roleId !== "ROLE-010";
}
