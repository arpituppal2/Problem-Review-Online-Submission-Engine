import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { Dialog } from '../../v2/ui/Dialog.jsx';
import Shortcuts from '../../v2/shell/Shortcuts.jsx';
import SearchDialog from '../../v2/shell/SearchDialog.jsx';

function Harness() {
  const [open, setOpen] = useState(false);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  return (
    <>
      <button id="opener" type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <button id="outside" type="button">
        Outside control
      </button>
      <button id="open-empty" type="button" onClick={() => setEmptyOpen(true)}>
        Open empty dialog
      </button>
      <button
        id="open-shortcuts"
        type="button"
        onClick={() => window.dispatchEvent(new Event('prose:open-shortcuts'))}
      >
        Open shortcuts
      </button>
      <button id="open-search" type="button" onClick={() => setSearchOpen(true)}>
        Open search
      </button>
      <Shortcuts />
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Browser dialog"
        footer={<button id="last" type="button">Close</button>}
      >
        <p>Dialog body</p>
        <button id="first" type="button">First action</button>
      </Dialog>

      <Dialog
        open={emptyOpen}
        onClose={() => setEmptyOpen(false)}
        title="Empty dialog"
      >
        <p>Nothing to focus here.</p>
      </Dialog>
    </>
  );
}

createRoot(document.getElementById('root')).render(
  <MemoryRouter>
    <Harness />
  </MemoryRouter>
);
