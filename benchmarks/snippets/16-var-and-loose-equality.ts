export function isEligibleUser(ageInput: string, role: string): boolean {
  var isAdult = Number(ageInput) >= 18;
  if (role == 'admin') {
    console.log('Admin access checked');
    return true;
  }
  return isAdult;
}
