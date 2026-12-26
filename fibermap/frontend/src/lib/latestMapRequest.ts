// Al navegar rápido solo se debe mostrar la respuesta correspondiente a la última vista.
export class LatestMapRequest {
  private current: AbortController | null = null;

  start() {
    this.cancel();
    this.current = new AbortController();
    return this.current;
  }

  isCurrent(controller: AbortController) {
    return this.current === controller && !controller.signal.aborted;
  }

  cancel() {
    this.current?.abort();
    this.current = null;
  }
}
