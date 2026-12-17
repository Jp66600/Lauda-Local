// Parsing and consumer execution deliberately have different error boundaries.
export function backendConsumer(
  consume: (value: any) => void,
  failed: (error: Error) => void,
) {
  let failure: Error | null = null;
  const accept = (value: unknown) => {
    if (failure) return;
    try { consume(value); }
    catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      failed(failure);
    }
  };
  return {
    accept,
    line(line: string) {
      if (failure) return;
      let value: unknown;
      try { value = JSON.parse(line); } catch { return; }
      accept(value);
    },
    get failure() { return failure; },
  };
}
