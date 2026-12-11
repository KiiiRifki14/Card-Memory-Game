export function isPropertyAvailable(health) {
  return health?.ws === true && health?.property?.enabled === true && health?.property?.storeReady === true;
}
