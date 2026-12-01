import React from 'react';

interface StarRatingProps {
  rating: number;
  onChange: (rating: number) => void;
}

const StarRating: React.FC<StarRatingProps> = ({ rating, onChange }) => (
  <div className="flex gap-1" role="radiogroup" aria-label="Nível">
    {[1, 2, 3, 4, 5].map(star => (
      <button
        key={star}
        type="button"
        role="radio"
        aria-checked={star === rating}
        aria-label={`Nível ${star}`}
        onClick={() => onChange(star)}
        className={`text-xl transition-all hover:scale-110 active:scale-90 ${
          star <= rating ? 'text-orange-500 drop-shadow-[0_0_8px_rgba(249,115,22,0.4)]' : 'text-slate-500 hover:text-orange-300'
        }`}
      >
        <i className={`fa-star ${star <= rating ? 'fa-solid' : 'fa-regular'}`}></i>
      </button>
    ))}
  </div>
);

export default React.memo(StarRating);
