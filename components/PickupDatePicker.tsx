import React from 'react';
import DatePicker, { registerLocale } from 'react-datepicker';
import { zhTW } from 'date-fns/locale/zh-TW';
// 順序固定：套件 CSS 先、覆寫 CSS 後（覆寫要蓋過套件）。兩者都只在日期選擇器 chunk 載入時才進來。
import 'react-datepicker/dist/react-datepicker.css';
import '../styles/datepicker-overrides.css';

// 月曆標題、星期改中文（原本是 December / Su Mo Tu）
registerLocale('zh-TW', zhTW);

interface PickupDatePickerProps {
  selected: Date | null;
  onChange: (date: Date | null) => void;
  minDate: Date;
  maxDate?: Date;
  filterDate: (date: Date) => boolean;
}

const PickupDatePicker: React.FC<PickupDatePickerProps> = ({ selected, onChange, minDate, maxDate, filterDate }) => (
  <DatePicker
    selected={selected}
    onChange={onChange}
    minDate={minDate}
    maxDate={maxDate}
    filterDate={filterDate}
    locale="zh-TW"
    dateFormat="yyyy-MM-dd（EEEEE）"
    placeholderText="請點擊選擇日期"
    className="custom-datepicker"
    required
  />
);

export default PickupDatePicker;
