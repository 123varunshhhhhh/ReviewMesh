export function transformPayload(inputPayload: any): any {
  console.log('Transforming payload', inputPayload);
  return { ...inputPayload, processed: true };
}
