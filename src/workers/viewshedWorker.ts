import {
  computeViewshedFromElevationsGrid,
  type ViewshedKernelInput,
} from '../utils/viewshedKernel';

export interface ViewshedWorkerRequest {
  requestId: string;
  input: ViewshedKernelInput;
}

export type ViewshedWorkerResponse =
  | {type: 'progress'; requestId: string; percent: number}
  | {
      type: 'done';
      requestId: string;
      cellsBuffer: ArrayBuffer;
      stats: ReturnType<typeof computeViewshedFromElevationsGrid>['stats'];
    }
  | {type: 'error'; requestId: string; message: string};

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<ViewshedWorkerRequest>) => void) | null;
  postMessage: (msg: ViewshedWorkerResponse, transfer?: Transferable[]) => void;
};

ctx.onmessage = (ev: MessageEvent<ViewshedWorkerRequest>) => {
  const {requestId, input} = ev.data;
  try {
    const res = computeViewshedFromElevationsGrid(input, (percent) => {
      ctx.postMessage({type: 'progress', requestId, percent});
    });
    const copy = new Uint8Array(res.cells.length);
    copy.set(res.cells);
    const bufferCopy: ArrayBuffer = copy.buffer;
    ctx.postMessage(
      {
        type: 'done',
        requestId,
        cellsBuffer: bufferCopy,
        stats: res.stats,
      },
      [bufferCopy],
    );
  } catch (err) {
    ctx.postMessage({
      type: 'error',
      requestId,
      message: err instanceof Error ? err.message : 'Erro no processamento do Viewshed em Web Worker.',
    });
  }
};
