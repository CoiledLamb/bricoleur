import './style.css';
import { BricoleurStudio } from './ui/app';

const appEl = document.getElementById('app');
if (appEl) {
  new BricoleurStudio(appEl);
}
