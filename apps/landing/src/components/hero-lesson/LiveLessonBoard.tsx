import { memo } from 'react'
import { Whiteboard, type CursorState, type WhiteboardHandle } from '@heytutor/whiteboard'

const CANVAS_W = 1200
const CANVAS_H = 700
const SURFACE_W = 956
const SURFACE_H = 556
const BOARD_SCALE = Math.min(SURFACE_W / CANVAS_W, SURFACE_H / CANVAS_H)

/* The machined bezel — .wb-frame from apps/tutor/app/globals.css, verbatim:
   bevelled side walls over a brushed face with the base ledge cut in as a hard
   stop, and the contact shadow as pure box-shadow so layout is untouched. */
const FRAME_STYLE = {
  background: 'linear-gradient(180deg, #242422 0, #212120 calc(100% - 9px), #171716 calc(100% - 9px), #171716 100%)',
  boxShadow: '0 0 0 1px rgba(255,255,255,0.06), 0 24px 56px -32px rgba(0,0,0,0.7)',
} as const

function LiveLessonBoard({
  boardRef,
  cursorState,
}: {
  boardRef: (handle: WhiteboardHandle | null) => void
  cursorState: CursorState
}) {

  return (
    <div style={{ position: 'relative', width: 988, height: 588, margin: '10px auto 0', borderRadius: 14, ...FRAME_STYLE }}>
      {/* recess the writing surface drops into (.wb-frame ::before) */}
      <div
        style={{
          position: 'absolute',
          inset: 11,
          borderRadius: 7,
          pointerEvents: 'none',
          zIndex: 0,
          boxShadow:
            'inset 0 3px 7px rgba(0, 0, 0, 0.55), inset 0 -1px 0 rgba(255, 255, 255, 0.05), inset 0 0 0 1px rgba(0, 0, 0, 0.55)',
        }}
      />

      {/* surface (.wb-surface) */}
      <div
        style={{
          position: 'absolute',
          top: 16,
          left: 16,
          right: 16,
          bottom: 16,
          borderRadius: 5,
          background: 'linear-gradient(180deg, #F6E4C4 0%, #EDD6AA 100%)',
          boxShadow:
            'inset 0 0 0 1px rgba(0, 0, 0, 0.07), inset 0 2px 3px rgba(0, 0, 0, 0.07), inset 0 -1px 0 rgba(255, 244, 220, 0.55)',
          overflow: 'hidden',
        }}
      >
        {/* The real whiteboard renderer (1200×700 canvas, scaled like SessionBoardCanvas) */}
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            transform: 'translate(-50%, -50%)',
            width: CANVAS_W * BOARD_SCALE,
            height: CANVAS_H * BOARD_SCALE,
          }}
        >
          <div
            style={{
              width: CANVAS_W,
              height: CANVAS_H,
              transform: `scale(${BOARD_SCALE})`,
              transformOrigin: 'top left',
            }}
          >
            <Whiteboard
              ref={boardRef}
              width={CANVAS_W}
              height={CANVAS_H}
              cursorState={cursorState}
              inkColor="#1B2A4A"
            />
          </div>
        </div>

      </div>

      {/* specular sweep across the bezel top, plus the inner hairline (.wb-frame ::after) */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 14,
          pointerEvents: 'none',
          zIndex: 1,
          boxShadow: 'inset 0 0 0 1px rgba(240, 246, 252, 0.045)',
        }}
      />
    </div>
  )
}

/* The board holds a live Konva stage. Its driver re-renders on a clock — the
   hero's lesson snapshot, or a use-case demo's typing caret — and none of that
   concerns the renderer, which only cares about the cursor. Left unmemoised the stage re-renders with every
   tick and the ink stops advancing. */
export default memo(LiveLessonBoard, (prev, next) =>
  prev.cursorState === next.cursorState &&
  prev.boardRef === next.boardRef,
)
