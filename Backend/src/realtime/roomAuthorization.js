function rolesFor(user) {
  if (Array.isArray(user?.roles)) return user.roles;
  return user?.role ? [user.role] : [];
}

export function canJoinRoom(user, room) {
  if (room === 'risk:global') return true;
  if (/^beach:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(room)) return true;
  if (!user) return false;

  const roles = rolesFor(user);
  if (room === 'risk:admin') return roles.includes('admin');

  const lifeguardRoom = /^lifeguard:([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(room);
  if (!lifeguardRoom || !roles.includes('lifeguard')) return false;
  return (
    Array.isArray(user.assignedBeachSlugs) && user.assignedBeachSlugs.includes(lifeguardRoom[1])
  );
}
