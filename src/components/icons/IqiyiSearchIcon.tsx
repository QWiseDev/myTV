// 爱奇艺官网原版搜索图标（www.iqiyi.com/static/media/search_icon.*.svg），
// 取形状路径改 fill=currentColor 以便随按钮着色（线上为 CSS mask + 背景色同效）
export default function IqiyiSearchIcon({
  className = '',
}: {
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox='0 0 24 24'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden
    >
      <g transform='translate(4 4)'>
        <path
          fillRule='evenodd'
          clipRule='evenodd'
          fill='currentColor'
          d='M7.5,0 C11.6421356,0 15,3.35786438 15,7.5 C15,9.21334207 14.4254833,10.7924986 13.4585872,12.0553321 L15.8518501,14.4495995 C16.0471123,14.6448616 16.0471123,14.9614441 15.8518501,15.1567062 L15.1447433,15.863813 C14.9494812,16.0590752 14.6328987,16.0590752 14.4376366,15.863813 L12.0422047,13.4686155 C10.7815627,14.4294544 9.20741039,15 7.5,15 C3.35786438,15 0,11.6421356 0,7.5 C0,3.35786438 3.35786438,0 7.5,0 Z M7.5,2 C4.46243388,2 2,4.46243388 2,7.5 C2,10.5375661 4.46243388,13 7.5,13 C10.5375661,13 13,10.5375661 13,7.5 C13,4.46243388 10.5375661,2 7.5,2 Z'
        />
      </g>
    </svg>
  );
}
