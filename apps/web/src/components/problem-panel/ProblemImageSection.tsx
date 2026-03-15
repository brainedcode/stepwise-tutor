interface Props {
  image?: string;
}

export function ProblemImageSection({ image }: Props) {
  return (
    <div className="board-block">
      <div className="board-label">Current Problem Image</div>
      {image ? <img className="blackboard-image" src={image} alt="Current math problem" /> : <div className="blackboard-placeholder">No image yet.</div>}
    </div>
  );
}
