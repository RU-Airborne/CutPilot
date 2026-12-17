import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  LogIn,
  LogOut,
} from 'lucide-react';
import type { GoogleStatus } from '../types';
import '../styles/sheets.css';
import { FilterBar } from './FilterBar';

type Props = {
  account: GoogleStatus;
  onConfigure: () => void;
  onSignIn: () => void;
  onSignOut?: () => void;
  onHelp: (url: string) => void;
  compact?: boolean;
};

export default function GoogleSetup({ account, onConfigure, onSignIn, onSignOut, onHelp, compact }: Props) {
  const [guide, setGuide] = useState(false);
  const [role, setRole] = useState<'join' | 'setup'>('join');
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (guide && !compact)
      heading.current?.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
  }, [guide, compact]);
  const { configured, signedIn, email } = account;
  const stepLink = (label: string, path: string) => (
    <button className="guide-link" onClick={() => onHelp('https://console.cloud.google.com/' + path)}>
      {label}
      <ExternalLink size={13} />
    </button>
  );
  return (
    <div className="sheets-setup">
      <div ref={heading} className="sheets-account">
        {!compact && (
          <div className="sheets-icon">
            <FileSpreadsheet size={23} />
          </div>
        )}
        <div className="sheets-identity">
          {!compact && <h3>Google Sheets</h3>}
          <div className="sheets-status">
            {signedIn ? (
              <>
                <Check size={15} />
                {email || 'Signed in'}
              </>
            ) : configured ? (
              'Client ready. Sign in with your Google account.'
            ) : (
              'Choose your team’s client JSON to enable Google sign-in.'
            )}
          </div>
        </div>
        <div className="sheets-actions">
          <button className="guide-toggle" aria-expanded={guide} onClick={() => setGuide(!guide)}>
            <BookOpen size={15} />
            Setup guide
            <ChevronDown size={13} />
          </button>
          {(!configured || !compact) && (
            <button className={!configured ? 'primary' : ''} onClick={onConfigure}>
              <FileJson size={15} />
              {configured ? 'Change client…' : 'Choose client JSON…'}
            </button>
          )}
          {signedIn
            ? onSignOut && (
                <button onClick={onSignOut}>
                  <LogOut size={15} />
                  Sign out
                </button>
              )
            : configured && (
                <button className="primary" onClick={onSignIn}>
                  <LogIn size={15} />
                  Sign in with Google
                </button>
              )}
        </div>
      </div>
      {guide && (
        <div className="sheets-guide">
          <FilterBar
            ariaLabel="Google Sheets setup guide"
            value={role}
            onChange={setRole}
            options={[
              { value: 'join', label: 'Join a team' },
              { value: 'setup', label: 'Set up for a team' },
            ]}
          />
          {role === 'join' ? (
            <ol>
              <li>
                <strong>Get the client file</strong>
                <p>
                  Ask your team lead for the CutPilot desktop client JSON and access to the team spreadsheet.
                  If the team has no client file yet, see <b>Set up for a team</b>.
                </p>
              </li>
              <li>
                <strong>Sign in on this computer</strong>
                <p>
                  Choose the JSON file, then sign in with the Google account that has spreadsheet access.
                  Approve the requested permissions in your browser.
                </p>
              </li>
              <li>
                <strong>{compact ? 'Connect the spreadsheet' : 'Open Cut tracker → Google Sheets'}</strong>
                <p>
                  Team sync fills in the shared spreadsheet automatically. For a live tracker, paste the link
                  and choose <b>Link spreadsheet</b>.
                </p>
              </li>
            </ol>
          ) : (
            <ol>
              <li>
                <strong>Choose a Google Cloud project</strong>
                <p>
                  Create or select one project for your team. Enable the Google Sheets API in that project.
                </p>
                {stepLink('Cloud Console', '')}
                {stepLink('Enable Sheets API', 'flows/enableapi?apiid=sheets.googleapis.com')}
              </li>
              <li>
                <strong>Configure Google Auth Platform</strong>
                <p>
                  In Branding, enter CutPilot and a support email. Choose Internal for an eligible Workspace
                  organization or External for mixed accounts. For an external app in testing, add teammates
                  under Audience → Test users.
                </p>
                <details>
                  <summary>Scopes for Data Access</summary>
                  <code>
                    openid
                    <br />
                    https://www.googleapis.com/auth/userinfo.email
                    <br />
                    https://www.googleapis.com/auth/spreadsheets
                  </code>
                </details>
                {stepLink('Branding', 'auth/branding')}
                {stepLink('Audience', 'auth/audience')}
                {stepLink('Data Access', 'auth/scopes')}
              </li>
              <li>
                <strong>Create a desktop client</strong>
                <p>
                  In Clients, choose Create client → Desktop app. Name it CutPilot and download the JSON. Give
                  it to teammates through a private channel. Keep it out of Git.
                </p>
                {stepLink('OAuth clients', 'auth/clients')}
              </li>
              <li>
                <strong>Grant spreadsheet access</strong>
                <p>
                  Keep general access restricted. Give Editor access to people who publish reports or update
                  the live tracker. Sharing the link through GitHub leaves Google permissions unchanged.
                </p>
              </li>
            </ol>
          )}
          <div className="guide-note">
            Testing access can expire. If Google blocks sign-in, check the test users list or contact your
            Workspace administrator.
            <button
              className="guide-link"
              onClick={() => onHelp('https://developers.google.com/workspace/sheets/api/quickstart/nodejs')}
            >
              Google’s setup instructions
              <ExternalLink size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
